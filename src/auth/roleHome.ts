import { APP_BASE_PATH } from '../config'
import type { Role } from './AuthProvider'

/**
 * Where each role's "Về trang chính" goes. A foreman's home is the base path:
 * RoleHome reads their membership there and sends them to their project. A
 * Thủ kho's is Vật tư (VT-ROLE-4); a Nhà thầu's is Gói thầu (GT-ROLE-5).
 */
export function roleHome(role: Role): string {
  if (role === 'admin') return `${APP_BASE_PATH}/admin/projects`
  if (role === 'viewer') return `${APP_BASE_PATH}/gs`
  if (role === 'storekeeper') return `${APP_BASE_PATH}/vat-tu`
  if (role === 'contractor') return `${APP_BASE_PATH}/goi-thau`
  return APP_BASE_PATH || '/'
}
