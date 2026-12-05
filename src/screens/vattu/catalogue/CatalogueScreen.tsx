import { EmptyState } from '../../../components/EmptyState'
import { VtPage } from '../components/VtPage'

/** Danh mục (VT-CAT): a placeholder of the Vật tư shell; T10 replaces this body. */
export function CatalogueScreen() {
  return (
    <VtPage title="Danh mục">
      <EmptyState title="Danh mục" />
    </VtPage>
  )
}
