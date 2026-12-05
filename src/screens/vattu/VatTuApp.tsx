import { lazy } from 'react'
import { Route, Routes } from 'react-router-dom'
import { VatTuLayout } from './VatTuLayout'
import { VtGate, VtNotFound } from './VtGate'

// Every screen its own chunk (bundle rules): a Thủ kho issuing on a phone
// never downloads the catalogue import or the analytics charts.
const OverviewScreen = lazy(() => import('./overview/OverviewScreen').then((m) => ({ default: m.OverviewScreen })))
const TraceScreen = lazy(() => import('./trace/TraceScreen').then((m) => ({ default: m.TraceScreen })))
const StockScreen = lazy(() => import('./stock/StockScreen').then((m) => ({ default: m.StockScreen })))
const OpeningScreen = lazy(() => import('./stock/OpeningScreen').then((m) => ({ default: m.OpeningScreen })))
const TransferScreen = lazy(() => import('./stock/TransferScreen').then((m) => ({ default: m.TransferScreen })))
const IssuesScreen = lazy(() => import('./issues/IssuesScreen').then((m) => ({ default: m.IssuesScreen })))
const IssueFormScreen = lazy(() => import('./issues/IssueFormScreen').then((m) => ({ default: m.IssueFormScreen })))
const AssetsScreen = lazy(() => import('./assets/AssetsScreen').then((m) => ({ default: m.AssetsScreen })))
const ReturnScreen = lazy(() => import('./assets/ReturnScreen').then((m) => ({ default: m.ReturnScreen })))
const InboundScreen = lazy(() => import('./inbound/InboundScreen').then((m) => ({ default: m.InboundScreen })))
const ReceiveScreen = lazy(() => import('./inbound/ReceiveScreen').then((m) => ({ default: m.ReceiveScreen })))
const OtherInScreen = lazy(() => import('./inbound/OtherInScreen').then((m) => ({ default: m.OtherInScreen })))
const RequestsScreen = lazy(() => import('./requests/RequestsScreen').then((m) => ({ default: m.RequestsScreen })))
const BudgetScreen = lazy(() => import('./budget/BudgetScreen').then((m) => ({ default: m.BudgetScreen })))
const VtProjectsScreen = lazy(() => import('./projects/VtProjectsScreen').then((m) => ({ default: m.VtProjectsScreen })))
const CatalogueScreen = lazy(() => import('./catalogue/CatalogueScreen').then((m) => ({ default: m.CatalogueScreen })))
const AnalyticsScreen = lazy(() => import('./analytics/AnalyticsScreen').then((m) => ({ default: m.AnalyticsScreen })))
const ConfigScreen = lazy(() => import('./config/ConfigScreen').then((m) => ({ default: m.ConfigScreen })))

/**
 * Vật tư (VT-NAV): the routes under `/vat-tu`, inside one shell. Every
 * active role reads every page (VT-ROLE-2); the forms are the writers'
 * (admin, Thủ kho) and a few pages the admin's alone, behind VtGate
 * (contract §5.1). The shell holds the one Suspense, so the frame stays
 * while a page's chunk loads.
 */
export function VatTuApp() {
  return (
    <Routes>
      <Route element={<VatTuLayout />}>
        <Route index element={<OverviewScreen />} />
        <Route path="truy-xuat" element={<TraceScreen />} />
        <Route path="ton-kho" element={<StockScreen />} />
        <Route path="ton-kho/ton-dau" element={<VtGate need="admin"><OpeningScreen /></VtGate>} />
        <Route path="ton-kho/chuyen" element={<VtGate need="writer"><TransferScreen /></VtGate>} />
        <Route path="cap-phat" element={<IssuesScreen />} />
        <Route path="cap-phat/moi" element={<VtGate need="writer"><IssueFormScreen /></VtGate>} />
        <Route path="cap-phat/:issueId/sua" element={<VtGate need="admin"><IssueFormScreen /></VtGate>} />
        <Route path="hoan-tra" element={<AssetsScreen />} />
        <Route path="hoan-tra/tra" element={<VtGate need="writer"><ReturnScreen /></VtGate>} />
        <Route path="nhap-kho" element={<InboundScreen />} />
        <Route path="nhap-kho/nhan-hang" element={<VtGate need="writer"><ReceiveScreen /></VtGate>} />
        <Route path="nhap-kho/nhap-khac" element={<VtGate need="writer"><OtherInScreen /></VtGate>} />
        <Route path="de-xuat" element={<RequestsScreen />} />
        <Route path="budget" element={<BudgetScreen />} />
        <Route path="du-an" element={<VtProjectsScreen />} />
        <Route path="danh-muc" element={<CatalogueScreen />} />
        <Route path="phan-tich" element={<AnalyticsScreen />} />
        <Route path="cau-hinh" element={<VtGate need="admin"><ConfigScreen /></VtGate>} />
        <Route path="*" element={<VtNotFound />} />
      </Route>
    </Routes>
  )
}
