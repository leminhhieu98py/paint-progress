import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Cấu hình (VT-CFG): a placeholder of the Vật tư shell; T10 replaces this body. */
export function ConfigScreen() {
  return (
    <VtPage title="Cấu hình">
      <EmptyState title="Cấu hình" />
    </VtPage>
  )
}
