import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Dự án (VT-PRJ): a placeholder of the Vật tư shell; T11 replaces this body. */
export function VtProjectsScreen() {
  return (
    <VtPage title="Dự án">
      <EmptyState title="Dự án" />
    </VtPage>
  )
}
