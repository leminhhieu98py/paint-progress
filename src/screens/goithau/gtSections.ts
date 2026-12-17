import {
  ContainerOutlined, DashboardOutlined, EditOutlined, FundOutlined, HistoryOutlined, InboxOutlined, LineChartOutlined,
  SettingOutlined, TeamOutlined,
} from '@ant-design/icons'
import type { ComponentType } from 'react'
import type { Role } from '../../auth/AuthProvider'
import { roleHome } from '../../auth/roleHome'
import { APP_BASE_PATH } from '../../config'
import { ENTRY_ROLES } from './useGtCan'

/** The address of the Gói thầu shell; every Gói thầu link starts here. */
export const GT_HREF = `${APP_BASE_PATH}/goi-thau`

/**
 * The sections of the Gói thầu shell (GT-NAV-2): `path` is the route suffix
 * under `/goi-thau` ('' for the package list). A package's own pages belong
 * to the list's section: they are opened from it.
 */
export interface GtSection {
  key: 'packages' | 'contractors'
  path: '' | 'nha-thau'
  label: string
  icon: ComponentType
  adminOnly?: boolean
}

export const GT_SECTIONS: readonly GtSection[] = [
  { key: 'packages', path: '', label: 'Gói thầu', icon: ContainerOutlined },
  { key: 'contractors', path: 'nha-thau', label: 'Nhà thầu', icon: TeamOutlined, adminOnly: true },
]

/** The sections a role sees: Nhà thầu is the admin's alone. */
export function gtSectionsFor(role: Role): GtSection[] {
  return GT_SECTIONS.filter((s) => !s.adminOnly || role === 'admin')
}

/**
 * One tab of a package page (GT-NAV-2, GT-NAV-5), `path` the segment after
 * `/goi-thau/<id>`; an `adminOnly` tab is shown to the admin alone (R8-ROLE-3).
 */
export interface GtTab {
  key: string
  path: string
  label: string
  icon: ComponentType
  adminOnly?: boolean
}

/** 5.0.0 (contract-rel5 §5.1): Kế hoạch is merged into KPI (`ke-hoach` redirects there). */
export const GT_TABS: readonly GtTab[] = [
  { key: 'overview', path: 'tong-quan', label: 'Tổng quan', icon: DashboardOutlined },
  { key: 'progress', path: 'tien-do', label: 'Tiến độ', icon: EditOutlined },
  { key: 'kpi', path: 'kpi', label: 'KPI', icon: LineChartOutlined },
  { key: 'manpower', path: 'nhan-luc', label: 'Nhân lực', icon: TeamOutlined },
  { key: 'productivity', path: 'nang-suat', label: 'Năng suất', icon: FundOutlined },
  { key: 'stock', path: 'vat-tu', label: 'Vật tư', icon: InboxOutlined },
  { key: 'history', path: 'lich-su', label: 'Lịch sử', icon: HistoryOutlined, adminOnly: true },
  { key: 'config', path: 'cau-hinh', label: 'Cấu hình', icon: SettingOutlined, adminOnly: true },
]

/** The tabs a role sees (R8-ROLE-3): Lịch sử and Cấu hình are the admin's. */
export function gtTabsFor(role: Role): GtTab[] {
  return GT_TABS.filter((t) => !t.adminOnly || role === 'admin')
}

/** The tab a package opens on (GT-NAV-4): Tiến độ for the contractor who updates it, Tổng quan for everyone else. */
export function gtDefaultTab(role: Role): string {
  return role === 'contractor' ? 'tien-do' : 'tong-quan'
}

/**
 * The phone's bottom bar (GT-NAV-5, contract-rel5 §5.1): the role's four
 * daily tabs -- the writers' (contractor, GS) entry tabs first, everyone
 * else's overview first -- then "Thêm".
 */
export const GT_PHONE_KEYS: Record<'writer' | 'other', string[]> = {
  writer: ['progress', 'manpower', 'stock', 'overview'],
  other: ['overview', 'progress', 'kpi', 'stock'],
}

function phoneTabsOf(role: Role): GtTab[] {
  const keys = GT_PHONE_KEYS[ENTRY_ROLES.includes(role) ? 'writer' : 'other']
  return keys.map((k) => GT_TABS.find((t) => t.key === k) as GtTab)
}

/** The bottom bar of a package on a phone: the role's four tabs in its order, then "Thêm" (`'more'`, R3-PHONE). */
export function gtPhoneTabs(role: Role): Array<GtTab | 'more'> {
  return [...phoneTabsOf(role), 'more']
}

/** The tabs behind "Thêm": every other tab the role sees, in tab order. */
export function gtMoreTabs(role: Role): GtTab[] {
  const bar = phoneTabsOf(role)
  return gtTabsFor(role).filter((t) => !bar.includes(t))
}

const SHELL_PATH = /^\/goi-thau(?:\/([^/]*))?(?:\/([^/]*))?(?:\/.*)?$/

/** The segments after `/goi-thau`, or undefined off the shell. */
function segmentsOf(pathname: string): { first: string; second: string | undefined } | undefined {
  if (!pathname.startsWith(APP_BASE_PATH)) return undefined
  const match = SHELL_PATH.exec(pathname.slice(APP_BASE_PATH.length))
  if (!match) return undefined
  return { first: match[1] ?? '', second: match[2] }
}

/** The section of the page on screen; a package's pages are the list's. Undefined off the shell. */
export function gtSectionOf(pathname: string): GtSection | undefined {
  const s = segmentsOf(pathname)
  if (!s) return undefined
  return GT_SECTIONS.find((x) => x.path === s.first) ?? GT_SECTIONS[0]
}

/** The package whose page is on screen (`/goi-thau/<id>/…`); undefined on the list and on Nhà thầu. */
export function gtPackageIdOf(pathname: string): string | undefined {
  const s = segmentsOf(pathname)
  if (!s || s.first === '' || GT_SECTIONS.some((x) => x.path === s.first)) return undefined
  return s.first
}

/** The tab of a package page on screen (`/goi-thau/<id>/<tab>`, the drawing editor under Cấu hình). */
export function gtTabOf(pathname: string): GtTab | undefined {
  if (gtPackageIdOf(pathname) === undefined) return undefined
  const second = segmentsOf(pathname)?.second
  return GT_TABS.find((t) => t.path === second)
}

/**
 * The way back out of Gói thầu (R-NAV): the admin's Quản trị, a GS's or
 * viewer's field home, the Thủ kho's Vật tư; the contractor lives here.
 */
export function gtBackLink(role: Role): { label: string; to: string } | null {
  if (role === 'admin') return { label: 'Quản trị', to: `${APP_BASE_PATH}/admin/projects` }
  if (role === 'gs' || role === 'viewer') return { label: 'Dự án', to: roleHome(role) }
  if (role === 'storekeeper') return { label: 'Vật tư', to: `${APP_BASE_PATH}/vat-tu` }
  return null
}

/**
 * A contractor whose list is one package (GT-NAV-3): it lands on it and is
 * offered no way back to the list. While the count is unknown it counts as
 * one, so no link shows that then goes away.
 */
export function gtSinglePackage(role: Role, packageCount: number | null): boolean {
  return role === 'contractor' && (packageCount === null || packageCount === 1)
}
