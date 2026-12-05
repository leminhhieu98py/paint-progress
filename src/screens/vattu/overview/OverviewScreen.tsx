import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Tổng quan (VT-DSH): a placeholder of the Vật tư shell; T17 replaces this body. */
export function OverviewScreen() {
  return (
    <VtPage title="Tổng quan">
      <EmptyState title="Tổng quan" />
    </VtPage>
  )
}
