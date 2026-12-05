import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Nhận hàng (VT-RCV): a placeholder of the Vật tư shell; T12 replaces this body. */
export function ReceiveScreen() {
  return (
    <VtPage title="Nhận hàng">
      <EmptyState title="Nhận hàng" />
    </VtPage>
  )
}
