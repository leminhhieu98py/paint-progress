import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Hoàn trả (VT-RET): a placeholder of the Vật tư shell; T15 replaces this body. */
export function ReturnScreen() {
  return (
    <VtPage title="Hoàn trả">
      <EmptyState title="Hoàn trả" />
    </VtPage>
  )
}
