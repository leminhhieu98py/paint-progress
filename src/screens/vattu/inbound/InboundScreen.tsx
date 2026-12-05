import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Nhận hàng & Nhập kho (VT-STK): a placeholder of the Vật tư shell; T13 replaces this body. */
export function InboundScreen() {
  return (
    <VtPage title="Nhận hàng & Nhập kho">
      <EmptyState title="Nhận hàng & Nhập kho" />
    </VtPage>
  )
}
