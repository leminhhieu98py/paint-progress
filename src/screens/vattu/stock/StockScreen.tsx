import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Tồn kho (VT-STK): a placeholder of the Vật tư shell; T13 replaces this body. */
export function StockScreen() {
  return (
    <VtPage title="Tồn kho">
      <EmptyState title="Tồn kho" />
    </VtPage>
  )
}
