import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Phân tích (VT-ANA): a placeholder of the Vật tư shell; T17 replaces this body. */
export function AnalyticsScreen() {
  return (
    <VtPage title="Phân tích">
      <EmptyState title="Phân tích" />
    </VtPage>
  )
}
