import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Tài sản & Hoàn trả (VT-AST): a placeholder of the Vật tư shell; T15 replaces this body. */
export function AssetsScreen() {
  return (
    <VtPage title="Tài sản & Hoàn trả">
      <EmptyState title="Tài sản & Hoàn trả" />
    </VtPage>
  )
}
