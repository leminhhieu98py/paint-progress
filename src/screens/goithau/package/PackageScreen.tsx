import { Tabs } from 'antd'
import { useContext } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { CategoryBadge } from '../../../components/CategoryBadge'
import type { CategoryValue } from '../../../components/categoryTone'
import { PACKAGE_STATUS_LABEL } from '../../../domain/goithau/format'
import { useFieldPhone } from '../../gs/fieldSections'
import { GtPage } from '../components/GtPage'
import { GtExportButton } from '../export/GtExportButton'
import { GT_HREF, gtSinglePackage, gtTabOf, gtTabsFor } from '../gtSections'
import { GtShellContext } from '../gtShell'
import { useGtCan } from '../useGtCan'
import { useGtPackage } from './usePackageData'

/**
 * A package's page (GT-NAV-2, contract §6.2): «<Tên gói> (<Mã gói>)» with
 * its status, the way back to the list (not for a contractor whose list is
 * this one package), «Xuất Excel», and on a desktop the tabs as navigation
 * -- on a phone they are the shell's bottom bar. The open tab renders below.
 */
export function PackageScreen() {
  const { data } = useGtPackage()
  const { role } = useGtCan()
  const { packageCount } = useContext(GtShellContext)
  const phone = useFieldPhone()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { pkg } = data
  const tab = gtTabOf(pathname)
  // Lịch sử and Cấu hình are the admin's (R8-ROLE-3): nobody else is shown them.
  const tabs = gtTabsFor(role)

  return (
    <GtPage
      title={`${pkg.name} (${pkg.code})`}
      badge={(
        <CategoryBadge category="gtPackageStatus" value={PACKAGE_STATUS_LABEL[pkg.status] as CategoryValue<'gtPackageStatus'>} />
      )}
      breadcrumbs={gtSinglePackage(role, packageCount)
        ? undefined
        : [{ label: 'Gói thầu', onClick: () => navigate(GT_HREF) }]}
      actions={<GtExportButton />}
    >
      {!phone && (
        <Tabs
          activeKey={tab?.key}
          onChange={(key) => {
            const next = tabs.find((t) => t.key === key)
            if (next) navigate(`${GT_HREF}/${pkg.id}/${next.path}`)
          }}
          items={tabs.map((t) => ({ key: t.key, label: t.label }))}
          tabBarStyle={{ marginBottom: 0 }}
        />
      )}
      <Outlet />
    </GtPage>
  )
}
