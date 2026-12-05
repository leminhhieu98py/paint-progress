import {
  AppstoreOutlined,
  BarChartOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  ExportOutlined,
  FileSearchOutlined,
  FolderOpenOutlined,
  ImportOutlined,
  SettingOutlined,
  ShoppingCartOutlined,
  ToolOutlined,
  WalletOutlined,
} from '@ant-design/icons'
import type { ComponentType } from 'react'
import type { Role } from '../../auth/AuthProvider'
import { APP_BASE_PATH } from '../../config'

/**
 * The sections of the Vật tư shell (VT-NAV-2): `path` is the route suffix
 * under `/vat-tu` ('' for Tổng quan), one segment, so a sub-page such as
 * `ton-kho/chuyen` belongs to the section of its first segment.
 */
export interface VtSection {
  key: string
  path: string
  label: string
  icon: ComponentType
  adminOnly?: boolean
}

export const VT_SECTIONS: readonly VtSection[] = [
  { key: 'overview', path: '', label: 'Tổng quan', icon: DashboardOutlined },
  { key: 'trace', path: 'truy-xuat', label: 'Truy xuất', icon: FileSearchOutlined },
  { key: 'stock', path: 'ton-kho', label: 'Tồn kho', icon: DatabaseOutlined },
  { key: 'issues', path: 'cap-phat', label: 'Cấp phát', icon: ExportOutlined },
  { key: 'assets', path: 'hoan-tra', label: 'Tài sản & Hoàn trả', icon: ToolOutlined },
  { key: 'inbound', path: 'nhap-kho', label: 'Nhận hàng & Nhập kho', icon: ImportOutlined },
  { key: 'requests', path: 'de-xuat', label: 'Đề xuất mua', icon: ShoppingCartOutlined },
  { key: 'budget', path: 'budget', label: 'Budget', icon: WalletOutlined },
  { key: 'projects', path: 'du-an', label: 'Dự án', icon: FolderOpenOutlined },
  { key: 'catalogue', path: 'danh-muc', label: 'Danh mục', icon: AppstoreOutlined },
  { key: 'analytics', path: 'phan-tich', label: 'Phân tích', icon: BarChartOutlined },
  { key: 'config', path: 'cau-hinh', label: 'Cấu hình', icon: SettingOutlined, adminOnly: true },
]

const byPath = (path: string): VtSection => VT_SECTIONS.find((s) => s.path === path)!

/** The sections a role sees: all of them for the admin, all but Cấu hình for everyone else. */
export function vtSectionsFor(role: Role): VtSection[] {
  return VT_SECTIONS.filter((s) => !s.adminOnly || role === 'admin')
}

/**
 * The phone's bottom bar (VT-NAV-3), `'more'` being "Thêm", which opens the
 * other sections. A writer's bar holds the warehouse's daily work; a
 * reader's, what they look things up in. "Nhập kho" is the short label of
 * the Nhận hàng & Nhập kho section, the full one does not fit a tab.
 */
export function vtPhoneTabs(role: Role): Array<VtSection | 'more'> {
  const writer = role === 'admin' || role === 'storekeeper'
  const tabs = writer
    ? [byPath('cap-phat'), { ...byPath('nhap-kho'), label: 'Nhập kho' }, byPath('ton-kho'), byPath('truy-xuat')]
    : [byPath(''), byPath('ton-kho'), byPath('truy-xuat')]
  return [...tabs, 'more']
}

const SHELL_PATH = /^\/vat-tu(?:\/([^/]*))?(?:\/.*)?$/

/** The section of the page on screen, by the first segment after `/vat-tu`; undefined off the shell or on an unknown segment. */
export function vtSectionOf(pathname: string): VtSection | undefined {
  if (!pathname.startsWith(APP_BASE_PATH)) return undefined
  const match = SHELL_PATH.exec(pathname.slice(APP_BASE_PATH.length))
  if (!match) return undefined
  return VT_SECTIONS.find((s) => s.path === (match[1] ?? ''))
}
