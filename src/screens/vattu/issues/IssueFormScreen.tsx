import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Phiếu cấp phát (VT-ISS): a placeholder of the Vật tư shell; T14 replaces this body. */
export function IssueFormScreen() {
  return (
    <VtPage title="Phiếu cấp phát">
      <EmptyState title="Phiếu cấp phát" />
    </VtPage>
  )
}
