import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Đề xuất mua (VT-PDX): a placeholder of the Vật tư shell; T12 replaces this body. */
export function RequestsScreen() {
  return (
    <VtPage title="Đề xuất mua">
      <EmptyState title="Đề xuất mua" />
    </VtPage>
  )
}
