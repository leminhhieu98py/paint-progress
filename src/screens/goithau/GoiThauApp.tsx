import { Route, Routes } from 'react-router-dom'
import { CopyrightPage } from '../../components/Copyright'
import { EmptyState } from '../../components/EmptyState'

/**
 * Gói thầu (GT-NAV-1): the routes under `/goi-thau`. A placeholder until the
 * shell, the package list and the package pages land (contract §6.1); the
 * mount, its role gate and every role's way here are already in place.
 */
export function GoiThauApp() {
  return (
    <Routes>
      <Route
        index
        element={
          <CopyrightPage>
            <EmptyState title="Gói thầu" />
          </CopyrightPage>
        }
      />
    </Routes>
  )
}
