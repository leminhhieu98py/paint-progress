import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Chuyển kho (VT-STK): a placeholder of the Vật tư shell; T13 replaces this body. */
export function TransferScreen() {
  return (
    <VtPage title="Chuyển kho">
      <EmptyState title="Chuyển kho" />
    </VtPage>
  )
}
