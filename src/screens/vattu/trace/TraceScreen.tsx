import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Truy xuất (VT-TRC): a placeholder of the Vật tư shell; T16 replaces this body. */
export function TraceScreen() {
  return (
    <VtPage title="Truy xuất">
      <EmptyState title="Truy xuất" />
    </VtPage>
  )
}
