import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Cấp phát (VT-ISS): a placeholder of the Vật tư shell; T14 replaces this body. */
export function IssuesScreen() {
  return (
    <VtPage title="Cấp phát">
      <EmptyState title="Cấp phát" />
    </VtPage>
  )
}
