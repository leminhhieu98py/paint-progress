import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Budget (VT-BUD): a placeholder of the Vật tư shell; T11 replaces this body. */
export function BudgetScreen() {
  return (
    <VtPage title="Budget">
      <EmptyState title="Budget" />
    </VtPage>
  )
}
