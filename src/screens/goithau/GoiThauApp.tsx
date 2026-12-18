import { lazy, type ReactNode } from 'react'
import { Navigate, Route, Routes, useParams } from 'react-router-dom'
import { GoiThauLayout } from './GoiThauLayout'
import { GtGate, GtNotFound } from './GtGate'
import { GT_HREF, gtDefaultTab } from './gtSections'
import { useGtCan } from './useGtCan'

// Every screen its own chunk (bundle rules): a contractor updating zones on
// a phone never downloads the Nhà thầu screen or the drawing editor.
const PackagesScreen = lazy(() => import('./packages/PackagesScreen').then((m) => ({ default: m.PackagesScreen })))
const ContractorsScreen = lazy(() =>
  import('./contractors/ContractorsScreen').then((m) => ({ default: m.ContractorsScreen })))
const PackageDataProvider = lazy(() =>
  import('./package/PackageDataProvider').then((m) => ({ default: m.PackageDataProvider })))
const PackageScreen = lazy(() => import('./package/PackageScreen').then((m) => ({ default: m.PackageScreen })))
const OverviewTab = lazy(() => import('./overview/OverviewTab').then((m) => ({ default: m.OverviewTab })))
const ProgressTab = lazy(() => import('./progress/ProgressTab').then((m) => ({ default: m.ProgressTab })))
const KpiTab = lazy(() => import('./kpi/KpiTab').then((m) => ({ default: m.KpiTab })))
const ManpowerTab = lazy(() => import('./manpower/ManpowerTab').then((m) => ({ default: m.ManpowerTab })))
const ProductivityTab = lazy(() =>
  import('./productivity/ProductivityTab').then((m) => ({ default: m.ProductivityTab })))
const StockTab = lazy(() => import('./stock/StockTab').then((m) => ({ default: m.StockTab })))
const HistoryTab = lazy(() => import('./history/HistoryTab').then((m) => ({ default: m.HistoryTab })))
const ConfigTab = lazy(() => import('./config/ConfigTab').then((m) => ({ default: m.ConfigTab })))
const GtZoneEditor = lazy(() => import('./editor/GtZoneEditor').then((m) => ({ default: m.GtZoneEditor })))

/** A package opens on the role's tab (GT-NAV-4): Tiến độ for a contractor, Tổng quan for everyone else. */
function DefaultTab() {
  const { role } = useGtCan()
  return <Navigate replace to={gtDefaultTab(role)} />
}

/** Another tab of the package on screen, by its path: the address of the open package with that tab. */
function ToTab({ path }: { path: string }) {
  const { packageId } = useParams()
  return <Navigate replace to={`${GT_HREF}/${packageId ?? ''}/${path}`} />
}

/**
 * A package page only the admin opens (R8-ROLE-3: Lịch sử, Cấu hình and
 * everything under it). Anyone else lands on Tổng quan -- the tab exists,
 * the role just does not see it.
 */
function AdminTab({ children }: { children: ReactNode }) {
  const { isAdmin } = useGtCan()
  return isAdmin ? <>{children}</> : <ToTab path="tong-quan" />
}

/**
 * Gói thầu (GT-NAV-1, contract §6.1): the routes under `/goi-thau`, inside
 * one shell. Every role the mount admits reads the list and the packages it
 * may read; Nhà thầu is the admin's, behind GtGate; Lịch sử, Cấu hình and
 * the drawing editor are the admin's too, behind AdminTab (contract-rel5
 * §5.1). The old Kế hoạch address leads to KPI, which holds the plans.
 * The shell holds the one Suspense, so the frame stays while a page's chunk
 * loads.
 */
export function GoiThauApp() {
  return (
    <Routes>
      <Route element={<GoiThauLayout />}>
        <Route index element={<PackagesScreen />} />
        <Route path="nha-thau" element={<GtGate need="admin"><ContractorsScreen /></GtGate>} />
        <Route path=":packageId" element={<PackageDataProvider />}>
          <Route element={<PackageScreen />}>
            <Route index element={<DefaultTab />} />
            <Route path="tong-quan" element={<OverviewTab />} />
            <Route path="tien-do" element={<ProgressTab />} />
            <Route path="ke-hoach" element={<ToTab path="kpi" />} />
            <Route path="kpi" element={<KpiTab />} />
            <Route path="nhan-luc" element={<ManpowerTab />} />
            <Route path="nang-suat" element={<ProductivityTab />} />
            <Route path="vat-tu" element={<StockTab />} />
            <Route path="lich-su" element={<AdminTab><HistoryTab /></AdminTab>} />
            <Route path="cau-hinh" element={<AdminTab><ConfigTab /></AdminTab>} />
          </Route>
          <Route path="cau-hinh/ban-ve/:drawingId" element={<AdminTab><GtZoneEditor /></AdminTab>} />
          <Route path="cau-hinh/*" element={<AdminTab><GtNotFound /></AdminTab>} />
          <Route path="lich-su/*" element={<AdminTab><GtNotFound /></AdminTab>} />
          <Route path="*" element={<GtNotFound />} />
        </Route>
        <Route path="*" element={<GtNotFound />} />
      </Route>
    </Routes>
  )
}
